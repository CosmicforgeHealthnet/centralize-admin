const express = require("express");
const { authenticate } = require("../../shared/middlewares/auth.middleware");

const accountsRoutes = require("./accounts").router;
const attendanceRoutes = require("./attendance").router;
const departmentsRoutes = require("./departments").router;
const documentsRoutes = require("./documents").router;
const employeesRoutes = require("./employees").router;
const hiringRoutes = require("./hiring").router;
const leavesRoutes = require("./leaves").router;
const payrollRoutes = require("./payroll").router;
const performanceRoutes = require("./performance").router;

const { staffReadLimit } = require("../hq/lifecycle/legacy");

const router = express.Router();
const limit = staffReadLimit();
// "mine" and "me" routes return the caller's own scope and stay open.
const unlessOwn = (req, res, next) => (/^\/(me|mine)(\/|$)/.test(req.path) ? next() : limit(req, res, next));

router.use(authenticate);

router.use("/accounts", unlessOwn, accountsRoutes);
router.use("/employees", unlessOwn, employeesRoutes);
router.use("/departments", unlessOwn, departmentsRoutes);
router.use("/attendance", unlessOwn, attendanceRoutes);
router.use("/leaves", unlessOwn, leavesRoutes);
router.use("/payroll", unlessOwn, payrollRoutes);
router.use("/hiring", hiringRoutes);
router.use("/performance", unlessOwn, performanceRoutes);
router.use("/documents", unlessOwn, documentsRoutes);

module.exports = router;
