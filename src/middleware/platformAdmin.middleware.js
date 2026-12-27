const User = require('../models/User');

/** E-mails autorizados no admin da plataforma (CSV em ADMIN_EMAILS). */
function getAdminEmails() {
  const raw = String(process.env.ADMIN_EMAILS || 'l_campioto@hotmail.com').trim();
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function isPlatformAdminEmail(email) {
  const em = String(email || '').trim().toLowerCase();
  if (!em) return false;
  return getAdminEmails().includes(em);
}

/**
 * Após `authenticate`: exige e-mail na allowlist ADMIN_EMAILS.
 * Anexa `req.platformAdminUser` (doc User sem password).
 */
async function requirePlatformAdmin(req, res, next) {
  try {
    const email = String(req.userEmail || '').trim().toLowerCase();
    if (!isPlatformAdminEmail(email)) {
      res.status(403).json({ message: 'Sem acesso ao admin da plataforma' });
      return;
    }
    const user = await User.findById(req.userId).select('-password');
    if (!user) {
      res.status(401).json({ message: 'Usuário não encontrado' });
      return;
    }
    if (!isPlatformAdminEmail(user.email)) {
      res.status(403).json({ message: 'Sem acesso ao admin da plataforma' });
      return;
    }
    req.platformAdminUser = user;
    next();
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro na autorização do admin' });
  }
}

module.exports = {
  getAdminEmails,
  isPlatformAdminEmail,
  requirePlatformAdmin,
};
