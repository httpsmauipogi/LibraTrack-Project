import { User } from "../models/index.js";

const normalizeEmail = (value = "") => String(value).trim().toLowerCase();

export const normalizeRole = (value) => {
  const role = String(value || "").trim().toLowerCase();
  return role === "member" || role === "visitors" ? "user" : role;
};

// Member-facing pages need a real account. The shared demo accounts are
// resolved to database rows on login, so a session always carries an email.
export const requireUser = (req, res, next) => {
  if (req.session?.user?.email) return next();

  req.flash("error_msg", "Please log in to continue.");
  return res.redirect("/login");
};

// Administrative pages are never public. The session role is refreshed from the
// shared database on every request so a demoted account loses access at once.
export const requireAdmin = async (req, res, next) => {
  const sessionUser = req.session?.user;
  if (!sessionUser?.email) {
    req.flash("error_msg", "Please log in with an administrator account.");
    return res.redirect("/login");
  }

  try {
    const account = await User.findOne({
      where: { email: normalizeEmail(sessionUser.email) }
    });
    const role = normalizeRole(account?.role);

    if (!account || role !== "admin") {
      req.flash("error_msg", "Only an administrator can access the admin site.");
      return res.redirect(403, "/dashboard");
    }

    req.adminUser = account;
    req.session.user = {
      ...sessionUser,
      id: account.memberId || account.id,
      name: account.name,
      email: normalizeEmail(account.email),
      role
    };
    res.locals.currentUser = req.session.user;
    res.locals.isAdmin = true;
    return next();
  } catch (error) {
    console.warn("⚠️ Could not verify administrator access:", error.message);
    req.flash("error_msg", "Unable to verify administrator access.");
    return res.redirect("/login");
  }
};
