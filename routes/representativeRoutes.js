const router = require('express').Router();
const c = require('../controllers/representativeController');
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.post('/register', c.register);
router.post('/login', c.login);
router.get('/visits', c.auth, c.mine);
router.post('/visits', c.auth, c.createVisit);
module.exports = router;
