import mongoose from 'mongoose';

/**
 * An uploaded picture kept in the database itself.
 *
 * Without S3, uploads were written to the server's own disk, and on Railway
 * that disk is wiped on every deploy: the banner records survived, their
 * pictures did not, and the home screen banners disappeared after each
 * release. Kept here, a picture lasts as long as the record pointing at it.
 * Uploads are capped at 8MB, well inside a document's 16MB limit.
 */
const storedImageSchema = new mongoose.Schema(
  {
    data: { type: Buffer, required: true },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    /** What it was uploaded for, e.g. "banners". */
    folder: { type: String, default: 'uploads', index: true },
    originalName: { type: String },
  },
  { timestamps: true }
);

export default mongoose.models.StoredImage || mongoose.model('StoredImage', storedImageSchema);
