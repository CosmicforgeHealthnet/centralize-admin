const { prisma } = require("../../shared/config/database");
const { mainPrisma } = require("../../shared/config/mainDatabase");
const { hashPassword } = require("../../shared/utils/password.util");
const { createAuditLog } = require("../../shared/middlewares/audit.middleware");
const ApiError = require("../../shared/utils/ApiError");
const mailLifecycle = require("../../shared/mail/mail-lifecycle");
const { accountChange } = require("../hq/lifecycle/legacy");

// Company-wide reading belongs to Executive and Super accounts. An Admin
// account works inside its own department and never with senior accounts.
const companyWide = (actor) => ["SUPER", "EXECUTIVE"].includes(actor?.tier);
function assertWithin(actor, user) {
  if (companyWide(actor)) return;
  if (!actor?.department || user.department !== actor.department || companyWide(user)) throw new ApiError(404, "User not found");
}

// Fields we never return to the client
const SAFE_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  position: true,
  department: true,
  tier: true,
  status: true,
  isTeamLead: true,
  mustChangePassword: true,
  lastLoginAt: true,
  lastLoginIp: true,
  createdAt: true,
  updatedAt: true,
  createdBy: true,
  mainAppUserId: true,
};

class AdminUsersService {
  async getAllUsers({ page = 1, limit = 20, tier, department, status, actor }) {
    const where = {};
    if (tier) where.tier = tier;
    if (department) where.department = department;
    if (status) where.status = status;
    if (!companyWide(actor)) where.AND = [actor?.department ? { department: actor.department, tier: { in: ["EMPLOYEE", "ADMIN"] } } : { id: actor?.id || "" }];

    const skip = (page - 1) * limit;
    const total = await prisma.adminUser.count({ where });
    const users = await prisma.adminUser.findMany({
      where,
      select: SAFE_USER_SELECT,
      orderBy: { createdAt: "desc" },
      skip,
      take: Number(limit),
    });

    return {
      users,
      pagination: {
        currentPage: Number(page),
        totalPages: Math.ceil(total / limit),
        totalItems: total,
        itemsPerPage: Number(limit),
      },
    };
  }

  async getUserById(id, actor) {
    const user = await prisma.adminUser.findUnique({
      where: { id },
      select: SAFE_USER_SELECT,
    });
    if (!user) throw new ApiError(404, "User not found");
    if (user.id !== actor?.id) assertWithin(actor, user);
    return user;
  }

  async createUser({ data, createdBy, req }) {
    const existing = await prisma.adminUser.findUnique({
      where: { email: data.email },
    });
    if (existing)
      throw new ApiError(409, "A user with this email already exists");

    const creator = await prisma.adminUser.findUnique({
      where: { id: createdBy },
    });

    if (["SUPER", "EXECUTIVE"].includes(data.tier)) {
      if (creator?.tier !== "SUPER") {
        throw new ApiError(
          403,
          "Only Super accounts can create Super or Executive accounts",
        );
      }
    }

    if (creator?.tier === "ADMIN") {
      if (!creator.department) {
        throw new ApiError(
          403,
          "Your account has no department assigned. Contact a Super admin.",
        );
      }
      if (data.department !== creator.department) {
        throw new ApiError(
          403,
          "You can only create accounts within your own department",
        );
      }
    }

    const hashed = await hashPassword(data.password);

    let mainAppUserId = null;
    if (data.department === "CUSTOMER_CARE") {
      const existingMainUser = await mainPrisma.users.findUnique({
        where: { email: data.email },
      });

      if (existingMainUser) {
        mainAppUserId = existingMainUser.id;
      } else {
        const mainAppUser = await mainPrisma.users.create({
          data: {
            fullName: data.name,
            email: data.email,
            role: "admin",
            status: "active",
          },
        });
        mainAppUserId = mainAppUser.id;
      }
    }

    const user = await prisma.adminUser.create({
      data: {
        ...data,
        password: hashed,
        mustChangePassword: true,
        status: "PENDING",
        createdBy,
        mainAppUserId,
      },
      select: SAFE_USER_SELECT,
    });

    await createAuditLog({
      adminUserId: createdBy,
      action: "USER_CREATED",
      targetId: user.id,
      targetType: "admin_user",
      metadata: {
        email: user.email,
        tier: user.tier,
        department: user.department,
      },
      req,
    });

    return user;
  }
  async updateUser({ id, data, updatedBy, req }) {
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) throw new ApiError(404, "User not found");
    const modifier = await prisma.adminUser.findUnique({ where: { id: updatedBy } });

    // Prevent modifying SUPER accounts unless you are SUPER
    if (user.tier === "SUPER" && modifier?.tier !== "SUPER") {
      throw new ApiError(403, "Only Super accounts can modify other Super accounts");
    }
    assertWithin(modifier, user);
    if (modifier?.tier !== "SUPER") {
      if (data.tier && data.tier !== user.tier && (companyWide(data) || id === updatedBy)) throw new ApiError(403, "Only Super accounts can assign Super or Executive tiers");
      if (!companyWide(modifier) && data.department && data.department !== modifier.department) throw new ApiError(403, "You can only manage accounts within your own department");
    }
    const change = await accountChange({ client: prisma, accountId: id, actor: modifier, existing: user, changes: data, source: "ADMIN_USER", req });

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.adminUser.update({ where: { id }, data, select: SAFE_USER_SELECT });
      await change.apply(tx);
      return row;
    });

    await createAuditLog({
      adminUserId: updatedBy,
      action: "USER_UPDATED",
      targetId: id,
      targetType: "admin_user",
      metadata: { changes: data },
      req,
    });

    return updated;
  }

  async deactivateUser({ id, deactivatedBy, reassignTo, req }) {
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) throw new ApiError(404, "User not found");
    if (id === deactivatedBy)
      throw new ApiError(400, "You cannot deactivate your own account");
    if (user.tier === "SUPER")
      throw new ApiError(403, "Super accounts cannot be deactivated");

    const actor = await prisma.adminUser.findUnique({ where: { id: deactivatedBy } });
    assertWithin(actor, user);

    const newOwnerId = reassignTo || deactivatedBy;
    const change = await accountChange({ client: prisma, accountId: id, actor, existing: user, changes: { status: "INACTIVE" }, source: "ADMIN_USER", req });

    await prisma.$transaction(async (tx) => {
      await change.apply(tx);
      await tx.refreshToken.updateMany({
        where: { adminUserId: id },
        data: { isRevoked: true },
      });

      await tx.team.updateMany({
        where: { createdBy: id },
        data: { createdBy: newOwnerId },
      });

      await tx.project.updateMany({
        where: { createdBy: id },
        data: { createdBy: newOwnerId },
      });

      await tx.leaveRequest.updateMany({
        where: { reviewedById: id, status: "PENDING" },
        data: { reviewedById: newOwnerId },
      });

      await tx.adminUser.update({
        where: { id },
        data: { status: "INACTIVE" },
      });
    });

    // Mail offboarding (best effort; never fails the deactivation).
    const mailOffboarding = await mailLifecycle.offboardMailForAccount({ accountId: id, actorId: deactivatedBy, trigger: "ADMIN_USER_INACTIVE", req });
    await change.mailResult(mailOffboarding);

    await createAuditLog({
      adminUserId: deactivatedBy,
      action: "USER_DEACTIVATED",
      targetId: id,
      targetType: "admin_user",
      metadata: { reassignedTo: newOwnerId, mailOffboarding: mailOffboarding.status },
      req,
    });
  }

  async activateUser({ id, activatedBy, req }) {
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) throw new ApiError(404, "User not found");

    const actor = await prisma.adminUser.findUnique({ where: { id: activatedBy } });
    if (user.tier === "SUPER" && actor?.tier !== "SUPER") throw new ApiError(403, "Only Super accounts can change Super account status");
    assertWithin(actor, user);
    const change = await accountChange({ client: prisma, accountId: id, actor, existing: user, changes: { status: "ACTIVE" }, source: "ADMIN_USER", req });

    // Reactivation deliberately restores nothing in Mail: memberships,
    // sender grants and forwarding stay revoked; IT re-grants explicitly.
    await prisma.$transaction(async (tx) => {
      await tx.adminUser.update({
        where: { id },
        data: { status: "ACTIVE", failedLoginAttempts: 0, lockedUntil: null },
      });
      await change.apply(tx);
    });

    await createAuditLog({
      adminUserId: activatedBy,
      action: "USER_ACTIVATED",
      targetId: id,
      targetType: "admin_user",
      req,
    });
  }

  async resetUserPassword({ id, newPassword, resetBy, req }) {
    const user = await prisma.adminUser.findUnique({ where: { id } });
    if (!user) throw new ApiError(404, "User not found");
    if (typeof newPassword !== "string" || !newPassword) throw new ApiError(400, "Enter a new password");

    // Prevent resetting SUPER passwords unless you are SUPER
    const resetter = await prisma.adminUser.findUnique({ where: { id: resetBy } });
    if (user.tier === "SUPER" && resetter?.tier !== "SUPER") {
      throw new ApiError(403, "Only Super accounts can reset Super account passwords");
    }
    assertWithin(resetter, user);
    const change = await accountChange({ client: prisma, accountId: id, actor: resetter, existing: user, changes: { credentials: true }, source: "ADMIN_USER", req });

    const hashed = await hashPassword(newPassword);

    await prisma.$transaction(async (tx) => {
      await tx.adminUser.update({
        where: { id },
        data: {
          password: hashed,
          mustChangePassword: true, // Force them to change on next login
          failedLoginAttempts: 0,
          status: user.status === "LOCKED" ? "ACTIVE" : user.status,
          lockedUntil: null,
        },
      });
      // Every session and refresh token ends with the old password.
      await change.apply(tx);
    });

    await createAuditLog({
      adminUserId: resetBy,
      action: "PASSWORD_RESET_COMPLETED",
      targetId: id,
      targetType: "admin_user",
      req,
    });
  }

  async getAuditLogs({ page = 1, limit = 50, adminUserId, action, actor }) {
    const where = {};
    if (!companyWide(actor)) where.AND = [actor?.department ? { adminUser: { is: { department: actor.department, tier: { in: ["EMPLOYEE", "ADMIN"] } } } } : { adminUserId: actor?.id || "" }];
    if (adminUserId) where.adminUserId = adminUserId;
    if (action) where.action = action;

    const skip = (page - 1) * limit;
    const total = await prisma.auditLog.count({ where });
    const logs = await prisma.auditLog.findMany({
      where,
      include: {
        adminUser: {
          select: { id: true, name: true, email: true, tier: true },
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: Number(limit),
    });

    return {
      logs,
      pagination: {
        currentPage: Number(page),
        totalPages: Math.ceil(total / limit),
        totalItems: total,
        itemsPerPage: Number(limit),
      },
    };
  }
}

module.exports = new AdminUsersService();
