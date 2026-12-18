"use strict";

// Prisma persistence for product action requests (table
// product_action_requests, manual migration 20261205_product_action_requests.sql).

function createActionRequestStore(client) {
  const table = () => client.productActionRequest;
  return {
    create: (data, auditFor) => client.$transaction(async (tx) => {
      const row = await tx.productActionRequest.create({ data });
      if (auditFor) await tx.auditLog.create({ data: auditFor(row) });
      return row;
    }),
    findById: (id) => table().findUnique({ where: { id } }),
    // Requests of one product visible to the caller: their own, or in a
    // section they can view.
    list: ({ productId, status, sections, requesterId, limit = 100 }) => table().findMany({
      where: { productId, ...(status ? { status } : {}), OR: [{ requesterId }, { section: { in: sections } }] },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    // Compare-and-set on status; returns the number of rows changed (0 or 1).
    transition: (id, fromStatus, data, auditEntry) => client.$transaction(async (tx) => {
      const { count } = await tx.productActionRequest.updateMany({ where: { id, status: fromStatus }, data });
      if (count === 1 && auditEntry) await tx.auditLog.create({ data: auditEntry });
      return count;
    }),
  };
}

module.exports = { createActionRequestStore };
