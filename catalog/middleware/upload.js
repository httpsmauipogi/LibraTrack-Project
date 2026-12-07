import fs from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { fileURLToPath } from "url";
import multer from "multer";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const uploadsRoot = path.resolve(appRoot, "..", "data", "uploads");
export const coverUploadDir = path.join(uploadsRoot, "covers");

fs.mkdirSync(coverUploadDir, { recursive: true });

const extensionFor = (file) => {
  const byMime = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/svg+xml": ".svg"
  };
  if (byMime[file.mimetype]) return byMime[file.mimetype];
  const original = path.extname(file.originalname || "").toLowerCase();
  return [".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg"].includes(original)
    ? original
    : ".jpg";
};

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, coverUploadDir),
  filename: (_req, file, callback) => {
    const stamp = Date.now();
    const suffix = randomBytes(6).toString("hex");
    callback(null, `cover-${stamp}-${suffix}${extensionFor(file)}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/^image\//i.test(file.mimetype || "")) {
      return callback(new Error("Cover image must be an image file."));
    }
    return callback(null, true);
  }
});

// Optional upload: JSON and urlencoded requests skip Multer and keep their
// parsed body, while multipart forms get req.file.
export const uploadCoverImage = (req, res, next) => {
  upload.single("coverImage")(req, res, (error) => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Cover image must be 5 MB or smaller."
      : error.message || "Could not upload the cover image.";
    return res.status(400).json({ error: message });
  });
};

export const uploadedCoverPath = (file) =>
  file ? `/uploads/covers/${file.filename}` : null;
