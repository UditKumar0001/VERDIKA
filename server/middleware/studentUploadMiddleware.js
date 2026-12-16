import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Stored strictly outside any public directory so only authorized Student + NBFC routes can read it
const privateIdeasDir = path.join(__dirname, '../private_uploads/student_ideas');
if (!fs.existsSync(privateIdeasDir)) {
  fs.mkdirSync(privateIdeasDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, privateIdeasDir);
  },
  filename: (_req, file, cb) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, `${file.fieldname}-${suffix}${ext}`);
  }
});

const ALLOWED_VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const ALLOWED_DOC_EXT = new Set(['.pdf', '.png', '.jpg', '.jpeg']);

const fileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.fieldname === 'pitch_video') {
    if (ALLOWED_VIDEO_EXT.has(ext) || (file.mimetype && file.mimetype.startsWith('video/'))) {
      return cb(null, true);
    }
    return cb(new Error('Pitch video must be an .mp4, .webm, or .mov file.'));
  }

  if (ALLOWED_DOC_EXT.has(ext) || file.mimetype === 'application/pdf' || (file.mimetype && file.mimetype.startsWith('image/'))) {
    return cb(null, true);
  }
  return cb(new Error(`Unsupported document type for ${file.fieldname}. Upload PDF, PNG, or JPG.`));
};

export const studentIdeaUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 45 * 1024 * 1024 }
}).fields([
  { name: 'pitch_video', maxCount: 1 },
  { name: 'pitch_deck', maxCount: 1 },
  { name: 'student_id_card', maxCount: 1 },
  { name: 'traction_proof', maxCount: 1 }
]);
