/*
 * © 2021 Thoughtworks, Inc.
 */

/**
 * Pins the observable behaviour of MongoDbCacheManager against an in-memory
 * fake that follows the calling convention of the *installed* MongoDB driver:
 *  - driver 4.x accepts a trailing callback on cursor.next() and
 *    countDocuments(), and returns a Promise when no callback is given
 *  - driver 5.x+ removed callbacks: a callback argument is ignored (cursor.next)
 *    or treated as the filter (countDocuments), and a Promise is always returned
 * This keeps the tests honest across a driver major upgrade: code that still
 * relies on callbacks hangs or misbehaves against the 5.x+ fake, exactly as it
 * would against a real server.
 */

import fs from 'fs'
import moment from 'moment'
import { Logger } from '@cloud-carbon-footprint/common'
import MongoDbCacheManager from '../MongoDbCacheManager'
import { EstimationRequest } from '../CreateValidRequest'
import * as helpers from '../common/helpers'

const driverMajor = parseInt(
  JSON.parse(fs.readFileSync(require.resolve('mongodb/package.json'), 'utf8'))
    .version,
  10,
)
const callbacksSupported = driverMajor < 5

type FakeCollections = Record<string, Record<string, unknown>[]>

const respond = <T>(
  callback: unknown,
  run: () => Promise<T>,
): Promise<T> | undefined => {
  if (callbacksSupported && typeof callback === 'function') {
    run().then(
      (value) => callback(undefined, value),
      (error) => callback(error),
    )
    return undefined
  }
  return run()
}

const createFakeDb = (
  collections: FakeCollections,
  options: { aggregateResult?: unknown[]; listCollectionsError?: Error } = {},
) => {
  const aggregate = jest.fn().mockImplementation(() => ({
    toArray: jest.fn().mockResolvedValue(options.aggregateResult ?? []),
  }))
  const createCollection = jest.fn().mockImplementation(async (name) => {
    collections[name] = collections[name] ?? []
  })
  const db = {
    listCollections: jest.fn().mockImplementation(({ name }) => ({
      next: (callback?: unknown) =>
        respond(callback, async () => {
          if (options.listCollectionsError) throw options.listCollectionsError
          return name in collections ? { name, type: 'collection' } : null
        }),
    })),
    collection: jest.fn().mockImplementation((name: string) => ({
      countDocuments: (...args: unknown[]) =>
        respond(
          args.find((arg) => typeof arg === 'function'),
          async () => (collections[name] ?? []).length,
        ),
      aggregate,
    })),
    createCollection,
  }
  return { db, aggregate, createCollection }
}

const useFakeDb = (db: unknown) => {
  MongoDbCacheManager.mongoClient = {
    db: jest.fn().mockReturnValue(db),
  } as unknown as typeof MongoDbCacheManager.mongoClient
}

const request: EstimationRequest = {
  startDate: new Date('2022-01-01'),
  endDate: new Date('2022-01-03'),
  ignoreCache: false,
  groupBy: 'day',
}

const requestedDates = () => [
  moment.utc('2022-01-01'),
  moment.utc('2022-01-02'),
  moment.utc('2022-01-03'),
]

const asIsoDates = (dates: moment.Moment[]) =>
  dates.map((date) => date.toISOString())

describe('MongoDbCacheManager driver contract', () => {
  jest.setTimeout(2000)

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'info').mockImplementation()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe('getEstimates', () => {
    it('returns the aggregated estimates when the collection exists', async () => {
      const cached = [
        {
          timestamp: new Date('2022-01-01'),
          groupBy: 'day',
          serviceEstimates: [{ cloudProvider: 'AWS', co2e: 1 }],
        },
      ]
      const { db, aggregate, createCollection } = createFakeDb(
        { 'estimates-by-day': [{}] },
        { aggregateResult: cached },
      )
      useFakeDb(db)

      const estimates = await new MongoDbCacheManager().getEstimates(
        request,
        'day',
      )

      expect(estimates).toEqual(cached)
      expect(db.listCollections).toHaveBeenCalledWith({
        name: 'estimates-by-day',
      })
      expect(aggregate).toHaveBeenCalledTimes(1)
      expect(aggregate.mock.calls[0][1]).toEqual({ allowDiskUse: true })
      expect(createCollection).not.toHaveBeenCalled()
    })

    it('creates the collection and returns no estimates when it does not exist', async () => {
      const { db, aggregate, createCollection } = createFakeDb({})
      useFakeDb(db)

      const estimates = await new MongoDbCacheManager().getEstimates(
        request,
        'week',
      )

      expect(estimates).toEqual([])
      expect(createCollection).toHaveBeenCalledWith('estimates-by-week')
      expect(aggregate).not.toHaveBeenCalled()
    })

    it('returns no estimates and logs a warning when listing collections fails', async () => {
      const { db } = createFakeDb(
        {},
        { listCollectionsError: new Error('connection lost') },
      )
      useFakeDb(db)

      const estimates = await new MongoDbCacheManager().getEstimates(
        request,
        'day',
      )

      expect(estimates).toEqual([])
      expect(Logger.prototype.warn).toHaveBeenCalledWith(
        'There was an error getting estimates from MongoDB: connection lost',
      )
    })
  })

  describe('getMissingDates', () => {
    beforeEach(() => {
      jest
        .spyOn(helpers, 'getDatesWithinRequestTimeFrame')
        .mockImplementation(requestedDates)
    })

    it('returns every requested date when the collection does not exist', async () => {
      const { db } = createFakeDb({})
      useFakeDb(db)

      const missingDates = await new MongoDbCacheManager().getMissingDates(
        request,
        'day',
      )

      expect(asIsoDates(missingDates)).toEqual(asIsoDates(requestedDates()))
    })

    it('returns every requested date when the collection is empty', async () => {
      const { db } = createFakeDb(
        { 'estimates-by-day': [] },
        { aggregateResult: [{ _id: null, dates: ['2022-01-01'] }] },
      )
      useFakeDb(db)

      const missingDates = await new MongoDbCacheManager().getMissingDates(
        request,
        'day',
      )

      expect(asIsoDates(missingDates)).toEqual(asIsoDates(requestedDates()))
    })

    it('returns only the dates that are not cached', async () => {
      const { db, aggregate } = createFakeDb(
        { 'estimates-by-day': [{}, {}] },
        {
          aggregateResult: [{ _id: null, dates: ['2022-01-01', '2022-01-03'] }],
        },
      )
      useFakeDb(db)

      const missingDates = await new MongoDbCacheManager().getMissingDates(
        request,
        'day',
      )

      expect(asIsoDates(missingDates)).toEqual([
        moment.utc('2022-01-02').toISOString(),
      ])
      expect(aggregate.mock.calls[0][1]).toEqual({ allowDiskUse: true })
    })

    it('returns no dates and logs a warning when listing collections fails', async () => {
      const { db } = createFakeDb(
        {},
        { listCollectionsError: new Error('connection lost') },
      )
      useFakeDb(db)

      const missingDates = await new MongoDbCacheManager().getMissingDates(
        request,
        'day',
      )

      expect(missingDates).toEqual([])
      expect(Logger.prototype.warn).toHaveBeenCalledWith(
        expect.stringContaining('There was an error getting missing dates'),
      )
    })
  })
})
