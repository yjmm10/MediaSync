import { describe, expect, it } from 'vitest'
import { authFromVolcQueryUser, authFromVolcUser } from '../volcengine'

describe('authFromVolcQueryUser', () => {
  it('parses Result.Account.Id', () => {
    expect(
      authFromVolcQueryUser({
        Result: {
          Account: { Id: 12345, DisplayName: 'alice', UserName: 'alice_u' },
        },
      }),
    ).toEqual({
      isAuthenticated: true,
      userId: '12345',
      username: 'alice',
    })
  })

  it('rejects ResponseMetadata.Error', () => {
    expect(
      authFromVolcQueryUser({
        ResponseMetadata: { Error: { Code: 'Unauthorized', Message: 'no' } },
        Result: { Account: { Id: 1 } },
      }),
    ).toBeNull()
  })

  it('rejects empty Result', () => {
    expect(authFromVolcQueryUser({ Result: {} })).toBeNull()
    expect(authFromVolcQueryUser({})).toBeNull()
  })
})

describe('authFromVolcUser', () => {
  it('parses xid', () => {
    expect(
      authFromVolcUser({
        err_no: 0,
        data: { xid: 'x1', volc_name: 'bob' },
      }),
    ).toEqual({
      isAuthenticated: true,
      userId: 'x1',
      username: 'bob',
      avatar: undefined,
    })
  })

  it('rejects non-zero err_no', () => {
    expect(
      authFromVolcUser({
        err_no: 1,
        data: { xid: 'x1' },
      }),
    ).toBeNull()
  })
})
