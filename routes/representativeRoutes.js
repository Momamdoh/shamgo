const router = require('express').Router();
const c = require('../controllers/representativeController');
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.post('/register', (req,res)=>res.status(403).json({status:'fail',message:'Accounts must be created by management'}));
router.post('/login', c.login);
router.get('/visits', c.auth, c.mine);
router.post('/visits', c.auth, c.createVisit);
module.exports = router;
