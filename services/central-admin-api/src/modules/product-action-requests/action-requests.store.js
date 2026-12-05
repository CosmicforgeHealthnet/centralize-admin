"use strict";

// Prisma persistence for product action requests (table
// product_action_requests, manual migration 20261205_product_action_requests.sql).

function createActionRequestStore(client) {
  const table = () => client.productActionRequest;
  return {
    create: (data) => table().create({ data }),
    findById: (id) => table().findUnique({ where: { id } }),
    // Requests of one product visible to the caller: their own, or in a
    // section they can view.
    list: ({ productId, status, sections, requesterId, limit = 100 }) => table().findMany({
      where: { productId, ...(status ? { status } : {}), OR: [{ requesterId }, { section: { in: sections } }] },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    // Compare-and-set on status; returns the number of rows changed (0 or 1).
    transition: async (id, fromStatus, data) => (await table().updateMany({ where: { id, status: fromStatus }, data })).count,
  };
}

module.exports = { createActionRequestStore };
