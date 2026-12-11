/*
 * © 2021 Thoughtworks, Inc.
 */

/**
 * Uses the real @azure/identity package (no jest.mock) to pin which
 * credential type AzureCredentialsProvider builds for each authentication
 * mode. Only constructors run: no token is requested and no network call is
 * made.
 */

import {
  ClientCertificateCredential,
  ClientSecretCredential,
  DefaultAzureCredential,
  WorkloadIdentityCredential,
} from '@azure/identity'
import { configLoader } from '@cloud-carbon-footprint/common'
import AzureCredentialsProvider from '../application/AzureCredentialsProvider'

jest.mock('@cloud-carbon-footprint/common', () => ({
  ...(jest.requireActual('@cloud-carbon-footprint/common') as Record<
    string,
    unknown
  >),
  configLoader: jest.fn(),
}))

const tenantId = '00000000-0000-0000-0000-000000000001'
const clientId = '00000000-0000-0000-0000-000000000002'

const mockAuthentication = (authentication: Record<string, string>) => {
  ;(configLoader as jest.Mock).mockReturnValue({
    AZURE: {
      authentication: {
        tenantId,
        clientId,
        clientSecret: 'test-client-secret',
        certificatePath: '/tmp/test-azure-client.pem',
        ...authentication,
      },
    },
  })
}

describe('AzureCredentialsProvider authentication modes (real @azure/identity)', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      AZURE_FEDERATED_TOKEN_FILE: '/tmp/test-azure-federated-token',
    }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('uses a client secret by default', async () => {
    mockAuthentication({ mode: 'DEFAULT' })

    const credential = await AzureCredentialsProvider.create()

    expect(credential).toBeInstanceOf(ClientSecretCredential)
    expect(typeof credential.getToken).toBe('function')
  })

  it('uses a client certificate in CERTIFICATE mode', async () => {
    mockAuthentication({ mode: 'CERTIFICATE' })

    const credential = await AzureCredentialsProvider.create()

    expect(credential).toBeInstanceOf(ClientCertificateCredential)
  })

  it('uses workload identity in WORKLOAD_IDENTITY mode', async () => {
    mockAuthentication({ mode: 'WORKLOAD_IDENTITY' })

    const credential = await AzureCredentialsProvider.create()

    expect(credential).toBeInstanceOf(WorkloadIdentityCredential)
  })

  it('uses the default credential chain in MANAGED_IDENTITY mode', async () => {
    mockAuthentication({ mode: 'MANAGED_IDENTITY' })

    const credential = await AzureCredentialsProvider.create()

    expect(credential).toBeInstanceOf(DefaultAzureCredential)
  })
})
