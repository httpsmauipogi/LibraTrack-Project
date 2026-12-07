/*
    MIT License
    
    Copyright (c) 2025 Christian I. Cabrera || XianFire Framework
    Mindoro State University - Philippines

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
    */

import { User } from "../models/userModel.js";
import { adminEmailFromCookie } from "../../shared/sso.js";

// Auth here applies only to member dashboard/borrowing and book-management
// routes. Borrowed Books and its review actions are permanently public and do
// not use this middleware. AUTH_REQUIRED=true enforces the remaining areas.
const authRequired = () =>
  String(process.env.AUTH_REQUIRED ?? "false").toLowerCase() === "true";

export const requireAuth = (req, res, next) => {
  if (!authRequired() || req.session.userId) return next();
  if (!req.session.userId) {
    req.flash("error_msg", "Please log in to continue.");
    return res.redirect("/login");
  }
  next();
};

const normalizeRole = (value) => {
  const role = String(value || "").trim().toLowerCase();
  return role === "member" || role === "visitors" ? "user" : role;
};

export const requireAdmin = (...roles) => {
  const allowed = (roles.length ? roles : ["admin"]).map(normalizeRole);
  return async (req, res, next) => {
    let user = null;

    if (req.session?.userId) {
      try {
        user = await User.findByPk(req.session.userId);
      } catch {
        user = null;
      }
    }

    // The central member portal signs this cookie for Admin/Staff sessions.
    // It lets the same administrator move between the three portals without a
    // second login, while the database role is still checked on every request.
    if (!user) {
      const email = adminEmailFromCookie(req);
      if (email) {
        try {
          user = await User.findOne({ where: { email } });
        } catch {
          user = null;
        }
      }
    }

    if (!user) {
      req.flash("error_msg", "Please sign in with an administrator account.");
      return res.redirect("/login");
    }

    if (!allowed.includes(normalizeRole(user.role))) {
      req.flash("error_msg", "You do not have permission to access the admin site.");
      return res.redirect(403, "/dashboard");
    }

    req.user = user;
    res.locals.currentUser = user;
    res.locals.isAdmin = normalizeRole(user.role) === "admin";
    return next();
  };
};

export const requireRole = (...roles) => {
  const allowed = roles.map(normalizeRole);
  return async (req, res, next) => {
    if (!authRequired()) return next();
    if (!req.session.userId) {
      req.flash("error_msg", "Please log in to continue.");
      return res.redirect("/login");
    }
    try {
      const user = await User.findByPk(req.session.userId);
      if (!user || !allowed.includes(normalizeRole(user.role))) {
        req.flash("error_msg", "You do not have permission to access this page.");
        return res.redirect("/login");
      }
      req.user = user;
      next();
    } catch (err) {
      req.flash("error_msg", "Unable to verify your role.");
      return res.redirect("/login");
    }
  };
};

export const attachUser = async (req, res, next) => {
  req.user = null;

  if (req.session.userId) {
    try {
      req.user = await User.findByPk(req.session.userId);
    } catch {
      req.user = null;
    }
  }

  if (!req.user) {
    const email = adminEmailFromCookie(req);
    if (email) {
      try {
        req.user = await User.findOne({ where: { email } });
      } catch {
        req.user = null;
      }
    }
  }

  res.locals.user = req.user;
  res.locals.currentUser = req.user;
  res.locals.isAdmin = normalizeRole(req.user?.role) === "admin";
  res.locals.currentPath = req.path;
  next();
};
