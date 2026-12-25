import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import ContactForm from './contact-form'

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: 'Jane' } })
  fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: 'Doe' } })
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'jane@example.com' } })
  fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: '412-555-0100' } })
  fireEvent.change(screen.getByLabelText(/message/i), {
    target: { value: 'Please quote my kitchen.' },
  })
}

describe('ContactForm', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('submits the required fields plus job address to /api/contact and shows a success message', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true }),
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContactForm />)
    fillRequiredFields()
    fireEvent.change(screen.getByLabelText(/job address/i), { target: { value: '123 Main St' } })
    fireEvent.change(screen.getByLabelText(/^city/i), { target: { value: 'Pittsburgh' } })
    fireEvent.change(screen.getByLabelText(/^state/i), { target: { value: 'PA' } })
    fireEvent.change(screen.getByLabelText(/^zip/i), { target: { value: '15201' } })
    fireEvent.click(screen.getByRole('button', { name: /send message/i }))

    await waitFor(() => {
      expect(screen.getByText(/thanks for reaching out/i)).toBeInTheDocument()
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/contact',
      expect.objectContaining({ method: 'POST' })
    )
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '412-555-0100',
      jobAddress: '123 Main St',
      jobCity: 'Pittsburgh',
      jobState: 'PA',
      jobZip: '15201',
      message: 'Please quote my kitchen.',
      website: '',
    })
  })

  it('submits successfully with the job address fields left blank', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true }),
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<ContactForm />)
    fillRequiredFields()
    fireEvent.click(screen.getByRole('button', { name: /send message/i }))

    await waitFor(() => {
      expect(screen.getByText(/thanks for reaching out/i)).toBeInTheDocument()
    })
  })

  it('shows an error message when the submission fails', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: 'Something went wrong sending your message.' }),
    }) as unknown as typeof fetch

    render(<ContactForm />)
    fillRequiredFields()
    fireEvent.click(screen.getByRole('button', { name: /send message/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i)
  })

  describe('spam traps', () => {
    afterEach(() => {
      delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
      delete (window as unknown as { turnstile?: unknown }).turnstile
    })

    it('renders a hidden honeypot website input that people and assistive tech skip', () => {
      const { container } = render(<ContactForm />)
      const input = container.querySelector('input[name="website"]') as HTMLInputElement
      expect(input).not.toBeNull()
      expect(input.tabIndex).toBe(-1)
      expect(input.getAttribute('autocomplete')).toBe('off')
      expect(input.closest('[aria-hidden="true"]')).not.toBeNull()
      const hidden = input.closest('[aria-hidden="true"]') as HTMLElement
      expect(hidden.style.position).toBe('absolute')
      expect(hidden.style.left).toBe('-10000px')
    })

    it('sends the typed honeypot value so the app can drop the request', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) })
      global.fetch = fetchMock as unknown as typeof fetch
      const { container } = render(<ContactForm />)
      fillRequiredFields()
      fireEvent.change(container.querySelector('input[name="website"]') as Element, {
        target: { value: 'http://spam.example' },
      })
      fireEvent.click(screen.getByRole('button', { name: /send message/i }))
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).website).toBe('http://spam.example')
    })

    it('sends how long the form was open as fillMs', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) })
      global.fetch = fetchMock as unknown as typeof fetch
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
      render(<ContactForm />)
      fillRequiredFields()
      now.mockReturnValue(1_007_500)
      fireEvent.click(screen.getByRole('button', { name: /send message/i }))
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).fillMs).toBe(7500)
    })

    it('renders the Turnstile widget when a site key is set and sends its token', async () => {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'fake-site-key'
      let callback: (token: string) => void = () => {}
      const render_ = jest.fn((_el: unknown, opts: { sitekey: string; callback: (t: string) => void }) => {
        callback = opts.callback
        return 'widget-1'
      })
      ;(window as unknown as { turnstile: unknown }).turnstile = { render: render_, reset: jest.fn() }
      const fetchMock = jest
        .fn()
        .mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) })
      global.fetch = fetchMock as unknown as typeof fetch

      render(<ContactForm />)
      await waitFor(() => expect(render_).toHaveBeenCalled())
      expect(render_.mock.calls[0][1].sitekey).toBe('fake-site-key')
      act(() => callback('token-abc'))
      fillRequiredFields()
      fireEvent.click(screen.getByRole('button', { name: /send message/i }))
      await waitFor(() => expect(fetchMock).toHaveBeenCalled())
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).turnstileToken).toBe('token-abc')
    })

    it('does not load Turnstile when no site key is set', () => {
      render(<ContactForm />)
      expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull()
    })

    it('shows the error text the server sends back', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: 'Too many requests. Try later.' }),
      }) as unknown as typeof fetch
      render(<ContactForm />)
      fillRequiredFields()
      fireEvent.click(screen.getByRole('button', { name: /send message/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/too many requests/i)
    })
  })
})
