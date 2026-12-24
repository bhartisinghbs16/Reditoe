/**
 * The delivery partner as a customer or a restaurant sees them on an order.
 *
 * One place, so both apps name the same person with the same details, and so
 * nothing else on the partner's record (email, bank, ID documents) goes out
 * with it.
 */
export const RIDER_CARD_FIELDS = [
  'name',
  'phone',
  'vehicleType',
  'vehicleName',
  'vehicleNumber',
  'currentRating',
  'avatar',
  'profilePhoto',
  'kycDocuments.photo',
  'kycDocuments.selfie',
].join(' ');

/** Null until a partner has said yes: until then nobody is bringing the order. */
export const riderCardFor = (order) => {
  const rider = order?.riderId;
  if (!rider?.name || order.riderAcceptance === 'pending') return null;

  const vehicleNumber = rider.vehicleNumber || '';
  const vehicleName = rider.vehicleName || rider.vehicleType || '';
  return {
    id: String(rider._id),
    name: rider.name,
    phone: rider.phone || '',
    photo:
      rider.kycDocuments?.photo ||
      rider.kycDocuments?.selfie ||
      rider.avatar ||
      rider.profilePhoto ||
      null,
    vehicleName,
    vehicleNumber,
    /** Both on one line, for the screens that have only one. */
    vehicle: [vehicleName, vehicleNumber].filter(Boolean).join(' · '),
    /** Null rather than 0: nobody has rated them yet. */
    rating: Number(rider.currentRating) || null,
  };
};
