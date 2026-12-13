const jwt = require("jsonwebtoken");
const { query } = require("./db");

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET must be set in the environment (see .env.example)");
}

function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, departmentId: user.department_id },
    JWT_SECRET,
    { expiresIn: "8h" }
  );
}

// `code: "TOKEN_INVALID"` is what the frontend keys off to sign the user out.
// Other 401s (e.g. wrong password on login) must NOT end the session.
function tokenInvalid(res, message) {
  return res.status(401).json({ error: message, code: "TOKEN_INVALID" });
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return tokenInvalid(res, "Missing bearer token");

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return tokenInvalid(res, "Invalid or expired token");
  }

  try {
    // Role, department and active status come from the database on every
    // request, not from the token — so deactivating or demoting a user takes
    // effect immediately instead of when their 8-hour token expires.
    const { rows } = await query(
      "SELECT id, role, department_id, active FROM users WHERE id = $1",
      [payload.sub]
    );
    const user = rows[0];
    if (!user || !user.active) return tokenInvalid(res, "This account is no longer active");
    req.auth = { ...payload, role: user.role, departmentId: user.department_id };
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      return res.status(403).json({ error: "Insufficient permissions for this action" });
    }
    next();
  };
}

module.exports = { signToken, requireAuth, requireRole };
