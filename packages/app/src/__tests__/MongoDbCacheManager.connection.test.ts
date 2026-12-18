/*
 * © 2021 Thoughtworks, Inc.
 */

/**
 * Uses the real MongoDB driver (no jest.mock('mongodb')) to pin how
 * MongoDbCacheManager.createDbConnection configures the client. No server is
 * needed: the URI points at a closed local port with a short server selection
 * timeout, so connect() fails fast and the error is logged.
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { configLoader, Logger } from '@cloud-carbon-footprint/common'
import MongoDbCacheManager from '../MongoDbCacheManager'

jest.mock('@cloud-carbon-footprint/common', () => ({
  ...(jest.requireActual('@cloud-carbon-footprint/common') as Record<
    string,
    unknown
  >),
  configLoader: jest.fn(),
}))

const unreachableUri =
  'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200&connectTimeoutMS=200'
// The client certificate is only used when TLS is on (tls=true or mongodb+srv)
const unreachableTlsUri = `${unreachableUri}&tls=true`

const fakePem = [
  '-----BEGIN CERTIFICATE-----',
  'dGVzdC1jZXJ0aWZpY2F0ZQ==',
  '-----END CERTIFICATE-----',
  '-----BEGIN PRIVATE KEY-----',
  'dGVzdC1wcml2YXRlLWtleQ==',
  '-----END PRIVATE KEY-----',
  '',
].join('\n')

describe('MongoDbCacheManager.createDbConnection (real driver)', () => {
  let tmpDir: string
  let pemPath: string

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccf-mongo-'))
    pemPath = path.join(tmpDir, 'client.pem')
    fs.writeFileSync(pemPath, fakePem)
  })

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'info').mockImplementation()
    jest.spyOn(Logger.prototype, 'error').mockImplementation()
  })

  afterEach(async () => {
    await MongoDbCacheManager.mongoClient?.close()
    MongoDbCacheManager.mongoClient = undefined
    jest.restoreAllMocks()
  })

  it('connects with only the URI when no credentials are configured', async () => {
    ;(configLoader as jest.Mock).mockReturnValue({
      MONGODB: { URI: unreachableUri },
    })

    await MongoDbCacheManager.createDbConnection()

    const options = MongoDbCacheManager.mongoClient.options
    expect(options.hosts.map(String)).toEqual(['127.0.0.1:1'])
    expect(options.serverApi).toBeUndefined()
    expect(options.key).toBeUndefined()
    expect(options.cert).toBeUndefined()
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      'There was an error connecting to the MongoDB client',
      expect.any(Error),
    )
  })

  it('uses the credentials file as both TLS client certificate and key, with the stable server API', async () => {
    ;(configLoader as jest.Mock).mockReturnValue({
      MONGODB: { URI: unreachableTlsUri, CREDENTIALS: pemPath },
    })

    await MongoDbCacheManager.createDbConnection()

    const options = MongoDbCacheManager.mongoClient.options
    expect(options.tls).toBe(true)
    expect(String(options.key)).toEqual(fakePem)
    expect(String(options.cert)).toEqual(fakePem)
    expect(options.serverApi).toEqual(expect.objectContaining({ version: '1' }))
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      'There was an error connecting to the MongoDB client',
      // TLS errors come from OpenSSL and fail a cross-realm instanceof check
      expect.objectContaining({ message: expect.any(String) }),
    )
  })
})
