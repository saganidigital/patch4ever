import {
  buildCookieHeader,
  getClientIp,
  getCookieName,
  guardMutationRequest,
  isHttpsRequest,
  logSecurityEvent,
  parseCookies,
  revokeToken,
  setNoStoreHeaders,
  verifySessionToken,
} from '../_lib/auth.js'

export default async function handler(req, res) {
  setNoStoreHeaders(res)

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  if (!guardMutationRequest(req, res, { requireJson: false })) {
    return
  }

  const cookies = parseCookies(req)
  const token = cookies[getCookieName()]
  let revoked = false
  if (token && process.env.ADMIN_SESSION_SECRET) {
    const payload = verifySessionToken(
      token,
      process.env.ADMIN_SESSION_SECRET,
      process.env.ADMIN_EMAIL,
    )
    if (payload?.jti) {
      await revokeToken(payload.jti, payload.exp)
      revoked = true
    }
  }

  logSecurityEvent('admin.logout', { ip: getClientIp(req), revoked })

  const expiredCookie = buildCookieHeader(getCookieName(), '', {
    maxAge: 0,
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: 'Strict',
    path: '/',
  })

  res.setHeader('Set-Cookie', expiredCookie)
  return res.status(200).json({ authenticated: false })
}
