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
  ["users", {model:User, fields:"fname lname email phone image isVerified isOnline createdAt"}],
  ["drivers", {model:Driver, fields:"firstname lastname email phone image vehicleCategory carType carNumber adminApprovalStatus isOnline isVerified createdAt"}],
  ["traders", {model:Trader, fields:"name institutionName email phone image category adminApprovalStatus isVerified isOnline createdAt"}],
  ["trips", {model:Trip, fields:"user driver fname lname phone startText destinationText vehicleCategory price status createdAt"}],
  ["products", {model:TraderAd, fields:"title category price image isActive trader createdAt"}],
  ["wallets", {model:Wallet, fields:"user balance currency createdAt"}],
  ["transactions", {model:WalletTransaction, fields:"user order type reason amount currency createdAt"}],
  ["driver-subscriptions", {model:Driver, fields:"firstname lastname email image isSubscriptionActive subscriptionExpiresAt monthlyPaymentAmount monthlyPaymentCurrency lastMonthlyPaymentAt"}],
  ["trader-subscriptions", {model:Trader, fields:"name email image isSubscriptionActive subscriptionExpiresAt monthlyPaymentAmount monthlyPaymentCurrency lastMonthlyPaymentAt"}],
  ["orders", {model:Order, fields:"user phone address status totalPrice paymentMethod paymentStatus createdAt"}]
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
function queryRecords(section, filter, page, limit) {
  const query = section.model.find(filter).select(section.fields).sort({_id:-1}).skip((page-1)*limit).limit(limit);
  for (const [field, model, select] of [
    ["user", User, "fname lname image isVerified"],
    ["driver", Driver, "firstname lastname image isVerified"],
    ["trader", Trader, "name institutionName image isVerified"]
  ]) {
    if (section.fields.split(" ").includes(field) && ["ObjectId", "ObjectID"].includes(section.model.schema.path(field)?.instance)) query.populate({path: field, model, select});
  }
  return query.lean();
}
async function readRecords(req,res,next){
  const input = req.method === "POST" ? req.body : req.query;
  if (!input || typeof input !== "object") return res.status(400).json({status:"fail",message:"Missing search parameters"});
  const section=sections.get(req.params.section);
  if(!section)return res.status(404).json({status:"fail",message:"Unknown section"});
  const page=Math.min(100000,Math.max(1,parseInt(input.page,10)||1));
  const limit=10;
  try {
    const base = section.filter ? section.filter() : {};
    const clauses = [base];
    const status = String(input.status || "");
    if (req.params.section === "trips" && ["pending", "accepted", "started", "completed", "cancelled"].includes(status)) clauses.push({status});
    if (req.params.section === "orders" && ["pending", "accepted", "shipped", "out_for_delivery", "completed", "rejected", "cancelled"].includes(status)) clauses.push({status});
    const q = String(input.q || input.search || "").trim().slice(0,100);
    if (q) {
      const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tokens = q.split(/\s+/).filter(Boolean);
      const textFields = section.fields.split(" ").filter(f => section.model.schema.path(f)?.instance === "String");
      const nameFields = model => model === User ? ["fname","lname","email","phone"] : model === Driver ? ["firstname","lastname","email","phone","carNumber"] : ["name","institutionName","email","phone"];
      const related = [];
      for (const [field, model] of [["user",User],["driver",Driver],["trader",Trader]]) {
        if (section.model.schema.path(field)?.instance !== "ObjectId" && section.model.schema.path(field)?.instance !== "ObjectID") continue;
        const fields = nameFields(model).filter(f => model.schema.path(f)?.instance === "String");
        const ids = await model.find({$and:tokens.map(t=>({$or:fields.map(f=>({[f]:new RegExp(escape(t),"i")}))}))}).distinct("_id");
        if(ids.length) related.push({[field]:{$in:ids}});
      }
      const direct = {$and:tokens.map(t => {
        const regex = new RegExp(escape(t), "i");
        const matches = textFields.map(f=>({[f]:regex}));
        if (/^[a-fA-F0-9]{24}$/.test(t)) {
          matches.push({_id:t});
          for(const f of section.fields.split(" ")) if (["ObjectId","ObjectID"].includes(section.model.schema.path(f)?.instance)) matches.push({[f]:t});
        }
        if (/^\d+(\.\d+)?$/.test(t)) for(const f of section.fields.split(" ")) if(section.model.schema.path(f)?.instance === "Number") matches.push({[f]:Number(t)});
        if(section.model === Order) matches.push({"items.title":regex});
        return matches.length ? {$or:matches} : {_id:null};
      })};
      clauses.push({$or:[direct,...related]});
    }
    const filter = {$and:clauses};
    const [records,total]=await Promise.all([queryRecords(section, filter, page, limit),section.model.countDocuments(filter)]);
    res.json({status:"success",records,total,page,limit,appliedQuery:q,appliedStatus:status,section:req.params.section,searchVersion:req.path.startsWith("/search-v5/") ? 5 : 4});
  }catch(e){next(e);}
}
router.get("/records/:section", readRecords);
router.post("/records/:section/search", readRecords);
router.post("/search-v5/:section", (req,res,next) => {
  if (!req.body || typeof req.body.q !== "string" || !Number.isInteger(req.body.page) || typeof req.body.status !== "string") return res.status(400).json({status:"fail",message:"V5 search body invalid"});
  return readRecords(req,res,next);
});
module.exports=router;
