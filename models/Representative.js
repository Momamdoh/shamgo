const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true, trim: true, maxlength: 30 },
  password: { type: String, required: true, select: false },
  status: { type: String, enum: ['pending','active','disabled'], default: 'pending', index: true }
}, { timestamps: true });
module.exports = mongoose.models.Representative || mongoose.model('Representative', schema);
