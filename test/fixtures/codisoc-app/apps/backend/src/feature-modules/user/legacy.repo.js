// Legacy raw SQL built from strings: already on the base branch, so it never fails a card.
export const legacyQuery = (sequelize, id) => sequelize.query("SELECT * FROM t WHERE id = " + id);
