const router = require("express").Router();
const admin = require("../middlewares/dashboardAdmin");
router.use(admin);
router.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});
const { Driver } = require("../models/Driver");
const { Order } = require("../models/Order");
const { Trader } = require("../models/Trader");
const { TraderAd } = require("../models/TraderAd");
const { User } = require("../models/User");
const { Wallet } = require("../models/Wallet");
const { WalletTransaction } = require("../models/WalletTransaction");
const { Trip } = require("../models/trip");
const sections = new Map([
  ["users", {model:User, fields:"fname lname email isVerified isOnline createdAt"}],
  ["drivers", {model:Driver, fields:"firstname lastname email phone vehicleCategory carType carNumber adminApprovalStatus isOnline isVerified createdAt"}],
  ["traders", {model:Trader, fields:"name institutionName email phone category adminApprovalStatus isVerified createdAt"}],
  ["trips", {model:Trip, fields:"user driver vehicleCategory price status createdAt"}],
  ["products", {model:TraderAd, fields:"title category price isActive trader createdAt"}],
  ["wallets", {model:Wallet, fields:"user balance currency createdAt"}],
  ["transactions", {model:WalletTransaction, fields:"user order type reason amount currency createdAt"}],
  ["driver-subscriptions", {model:Driver, fields:"firstname lastname email isSubscriptionActive subscriptionExpiresAt monthlyPaymentAmount monthlyPaymentCurrency lastMonthlyPaymentAt"}],
  ["trader-subscriptions", {model:Trader, fields:"name email isSubscriptionActive subscriptionExpiresAt monthlyPaymentAmount monthlyPaymentCurrency lastMonthlyPaymentAt"}],
  ["orders", {model:Order, fields:"status totalPrice paymentMethod paymentStatus createdAt"}]
]);
sections.set("activeTrips", {...sections.get("trips"), filter: () => ({status: {$in: ["accepted", "started"]}})});
sections.set("pendingOrders", {...sections.get("orders"), filter: () => ({status: "pending"})});
sections.set("activeDriverSubscriptions", {...sections.get("driver-subscriptions"), filter: () => ({isSubscriptionActive: true, subscriptionExpiresAt: {$gt: new Date()}})});
sections.set("activeTraderSubscriptions", {...sections.get("trader-subscriptions"), filter: () => ({isSubscriptionActive: true, subscriptionExpiresAt: {$gt: new Date()}})});
router.get("/dashboard", async (req,res,next)=>{
  try {
    const keys = ["users","drivers","traders","trips","products","wallets","transactions","orders"];
    const counts = await Promise.all(keys.map(k=>sections.get(k).model.countDocuments()));
    const [pendingDrivers,pendingTraders,activeTrips,pendingOrders,activeDriverSubscriptions,activeTraderSubscriptions] = await Promise.all([
      Driver.countDocuments({adminApprovalStatus:"pending",isVerified:true}), Trader.countDocuments({adminApprovalStatus:"pending",isVerified:true}), Trip.countDocuments({status:{$in:["accepted","started"]}}), Order.countDocuments({status:"pending"}), Driver.countDocuments({isSubscriptionActive:true,subscriptionExpiresAt:{$gt:new Date()}}), Trader.countDocuments({isSubscriptionActive:true,subscriptionExpiresAt:{$gt:new Date()}})
    ]);
    res.json({status:"success",stats:{...Object.fromEntries(keys.map((k,i)=>[k,counts[i]])),pendingDrivers,pendingTraders,activeTrips,pendingOrders,activeDriverSubscriptions,activeTraderSubscriptions}});
  } catch(e){next(e);}
});
router.get("/records/:section",async(req,res,next)=>{
  const section=sections.get(req.params.section);
  if(!section)return res.status(404).json({status:"fail",message:"Unknown section"});
  const page=Math.min(100000,Math.max(1,parseInt(req.query.page,10)||1));
  const limit=30;
  try {
    const filter = section.filter ? section.filter() : {};
    const [records,total]=await Promise.all([section.model.find(filter).select(section.fields).sort({_id:-1}).skip((page-1)*limit).limit(limit).lean(),section.model.countDocuments(filter)]);
    res.json({status:"success",records,total,page,limit});
  }catch(e){next(e);}
});
module.exports=router;