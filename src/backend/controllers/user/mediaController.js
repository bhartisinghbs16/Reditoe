import mongoose from 'mongoose';
import StoredImage from '../../models/StoredImage.js';

/**
 * GET /api/media/:id - a picture kept in the database (see StoredImage).
 *
 * Public, like the /uploads files it replaces for banners: these are posters
 * shown to every customer. A stored image never changes under its id, so
 * phones and the console may cache it for a long time.
 */
export const getStoredImage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ status: 'error', message: 'Image not found' });
    }
    const image = await StoredImage.findById(id).lean();
    if (!image) {
      return res.status(404).json({ status: 'error', message: 'Image not found' });
    }
    const bytes = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data.buffer ?? image.data);
    res.set({
      'Content-Type': image.contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      // The console and the apps load it from other origins.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return res.status(200).send(bytes);
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
};

export default { getStoredImage };
