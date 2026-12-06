const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  representative: { type: mongoose.Schema.Types.ObjectId, ref: 'Representative', required: true, index: true },
  shopName: { type: String, required: true, trim: true, maxlength: 150 },
  ownerName: { type: String, trim: true, maxlength: 120 },
  phone: { type: String, required: true, unique: true },
  address: { type: String, trim: true, maxlength: 500 },
  locationMethod: { type: String, enum: ['gps','manual'], required: true },
  latitude: { type: Number, min: -90, max: 90 },
  longitude: { type: Number, min: -180, max: 180 },
  notes: { type: String, trim: true, maxlength: 500 },
  day: { type: String, required: true, index: true },
  commissionCents: { type: Number, default: 150, immutable: true, required: true },
  currency: { type: String, default: 'USD', immutable: true }
}, { timestamps: true });
schema.index({ representative: 1, day: 1, createdAt: -1 });
module.exports = mongoose.models.ShopVisit || mongoose.model('ShopVisit', schema);
