const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    actorName: {
      type: String,
      required: true,
    },
    actorRole: {
      type: String,
      required: true,
    },
    method: String,
    route: String,
    target: String,
    action: String,
    outcome: {
      type: String,
      enum: ["started", "finished", "aborted", "denied"],
      default: "started",
    },
    httpStatus: Number,
    applicationStatus: String,
    finishedAt: Date,
  },
  { timestamps: true }
);

module.exports = mongoose.model("AdminAuditLog", schema);