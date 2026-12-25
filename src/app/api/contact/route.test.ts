/**
 * @jest-environment node
 */
const originalEnv = process.env.ZAPIER_WEBHOOK_URL
const originalFetch = global.fetch

const validSubmission = {
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'jane@example.com',
  phone: '412-555-0100',
  jobAddress: '123 Main St',
  jobCity: 'Pittsburgh',
  jobState: 'PA',
  jobZip: '15201',
  message: 'Please quote my kitchen.',
}

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/contact', () => {
  beforeEach(() => {
    process.env.ZAPIER_WEBHOOK_URL = 'https://hooks.zapier.com/hooks/catch/test/'
    delete process.env.APP_INTAKE_URL
  })

  afterEach(() => {
    process.env.ZAPIER_WEBHOOK_URL = originalEnv
    global.fetch = originalFetch
    jest.resetModules()
  })

  it('forwards a valid submission to the Zapier webhook and returns success', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 })
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    const response = await POST(makeRequest(validSubmission))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://hooks.zapier.com/hooks/catch/test/',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          firstName: 'Jane',
          lastName: 'Doe',
          email: 'jane@example.com',
          phone: '412-555-0100',
          jobAddress: '123 Main St',
          jobCity: 'Pittsburgh',
          jobState: 'PA',
          jobZip: '15201',
          message: 'Please quote my kitchen.',
          source: 'theproperpainter.com contact form',
        }),
      })
    )
  })

  it('accepts a submission with the job address fields left blank', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 })
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    const response = await POST(
      makeRequest({
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
        phone: '412-555-0100',
        message: 'Please quote my kitchen.',
      })
    )

    expect(response.status).toBe(200)
  })

  it.each(['firstName', 'lastName', 'email', 'phone', 'message'])(
    'rejects a submission missing the required field "%s"',
    async (field) => {
      const fetchMock = jest.fn()
      global.fetch = fetchMock as unknown as typeof fetch

      const { POST } = await import('./route')
      const response = await POST(makeRequest({ ...validSubmission, [field]: '' }))

      expect(response.status).toBe(400)
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

  it('rejects a submission with an invalid email', async () => {
    const { POST } = await import('./route')
    const response = await POST(makeRequest({ ...validSubmission, email: 'not-an-email' }))

    expect(response.status).toBe(400)
  })

  it('returns a 500 with a helpful message when the webhook is not configured', async () => {
    delete process.env.ZAPIER_WEBHOOK_URL

    const { POST } = await import('./route')
    const response = await POST(makeRequest(validSubmission))
    const body = await response.json()

    expect(response.status).toBe(500)
    expect(body.error).toMatch(/call or email/i)
  })

  it('returns a 502 when the Zapier webhook call fails', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch

    const { POST } = await import('./route')
    const response = await POST(makeRequest(validSubmission))

    expect(response.status).toBe(502)
  })

  it('does not call the app and keeps posting to Zapier while APP_INTAKE_URL is unset', async () => {
    process.env.WEB_QUOTE_INTAKE_KEY = 'fake-key'
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 })
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    await POST(makeRequest({ ...validSubmission, website: '', fillMs: 9000, turnstileToken: 't' }))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://hooks.zapier.com/hooks/catch/test/')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('turnstileToken')
    delete process.env.WEB_QUOTE_INTAKE_KEY
  })
})

describe('POST /api/contact with APP_INTAKE_URL set', () => {
  const appUrl = 'https://app.example.test/api/intake/web-quote'

  beforeEach(() => {
    process.env.ZAPIER_WEBHOOK_URL = 'https://hooks.zapier.com/hooks/catch/test/'
    process.env.APP_INTAKE_URL = appUrl
    process.env.WEB_QUOTE_INTAKE_KEY = 'fake-key'
  })

  afterEach(() => {
    process.env.ZAPIER_WEBHOOK_URL = originalEnv
    delete process.env.APP_INTAKE_URL
    delete process.env.WEB_QUOTE_INTAKE_KEY
    global.fetch = originalFetch
    jest.restoreAllMocks()
    jest.resetModules()
  })

  function appResponse(status: number, json: unknown) {
    return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(json) }
  }

  function makeIntakeRequest(body: unknown, headers: Record<string, string> = {}): Request {
    return new Request('http://localhost/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  }

  it('posts to the app with the key header and the added fields, and returns success', async () => {
    const fetchMock = jest.fn().mockResolvedValue(appResponse(200, { ok: true }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    const response = await POST(
      makeIntakeRequest(
        { ...validSubmission, website: '', fillMs: 8123, turnstileToken: 'tok', photoUrls: ['x'] },
        { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }
      )
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(appUrl)
    expect(init.method).toBe('POST')
    expect(init.headers['x-intake-key']).toBe('fake-key')
    expect(init.headers['Content-Type']).toBe('application/json')
    const sent = JSON.parse(init.body)
    expect(sent).toMatchObject({
      ...validSubmission,
      website: '',
      fillMs: 8123,
      turnstileToken: 'tok',
      clientIp: '203.0.113.9',
    })
    expect(sent.requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(sent).not.toHaveProperty('photoUrls')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('falls back to x-real-ip when there is no x-forwarded-for', async () => {
    const fetchMock = jest.fn().mockResolvedValue(appResponse(200, { ok: true }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    await POST(makeIntakeRequest(validSubmission, { 'x-real-ip': '198.51.100.4' }))

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).clientIp).toBe('198.51.100.4')
  })

  it('sends empty defaults for the trap fields when the browser sent none', async () => {
    const fetchMock = jest.fn().mockResolvedValue(appResponse(200, { ok: true }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    await POST(makeIntakeRequest(validSubmission))

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.website).toBe('')
    expect(sent.turnstileToken).toBe('')
    expect(sent.fillMs).toBe(0)
    expect(sent.clientIp).toBe('')
  })

  it.each([400, 429])('passes the app error text through on a %i', async (status) => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(appResponse(status, { error: 'Please try again.' })) as unknown as typeof fetch

    const { POST } = await import('./route')
    const response = await POST(makeIntakeRequest(validSubmission))

    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error: 'Please try again.' })
  })

  it.each([401, 500, 503])('shows the generic message when the app answers %i', async (status) => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(appResponse(status, { message: 'Not allowed.' })) as unknown as typeof fetch
    jest.spyOn(console, 'error').mockImplementation(() => {})

    const { POST } = await import('./route')
    const response = await POST(makeIntakeRequest(validSubmission))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body.error).toMatch(/something went wrong sending your message/i)
  })

  it('shows the generic message when the app call throws or times out', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('timeout')) as unknown as typeof fetch
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    const { POST } = await import('./route')
    const response = await POST(makeIntakeRequest(validSubmission))

    expect(response.status).toBe(502)
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('jane@example.com')
  })

  it('does not call Zapier when the app is configured', async () => {
    const fetchMock = jest.fn().mockResolvedValue(appResponse(200, { ok: true }))
    global.fetch = fetchMock as unknown as typeof fetch

    const { POST } = await import('./route')
    await POST(makeIntakeRequest(validSubmission))

    expect(fetchMock.mock.calls.every(([u]) => u === appUrl)).toBe(true)
  })

  it('returns the unavailable message when the app key is missing', async () => {
    delete process.env.WEB_QUOTE_INTAKE_KEY
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    jest.spyOn(console, 'error').mockImplementation(() => {})

    const { POST } = await import('./route')
    const response = await POST(makeIntakeRequest(validSubmission))

    expect(response.status).toBe(500)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
