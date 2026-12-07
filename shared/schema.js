// Small, idempotent upgrades for databases created by older LibraTrack builds.
// Sequelize's plain `sync()` creates missing tables, but it never adds columns
// to a table that already exists. Every portal calls this after `sync()`.
export const ensureSchemaCompatibility = async (sequelize, DataTypes) => {
  const queryInterface = sequelize.getQueryInterface();

  const addColumnIfMissing = async (table, column, definition) => {
    let description;
    try {
      description = await queryInterface.describeTable(table);
    } catch {
      return;
    }
    if (description[column]) return;
    try {
      await queryInterface.addColumn(table, column, definition);
    } catch (error) {
      // Multiple portals can start together and race on the same migration.
      // If the column now exists, another process already added it.
      const latest = await queryInterface.describeTable(table).catch(() => ({}));
      if (!latest[column]) throw error;
    }
  };

  await addColumnIfMissing("books", "publisher", {
    type: DataTypes.STRING,
    allowNull: true
  });
  await addColumnIfMissing("books", "publication_year", {
    type: DataTypes.INTEGER,
    allowNull: true
  });
  await addColumnIfMissing("books", "description", {
    type: DataTypes.TEXT,
    allowNull: true
  });
  await addColumnIfMissing("books", "cover_image", {
    type: DataTypes.TEXT,
    allowNull: true
  });

  // Older releases used "member" and "visitors" for ordinary patrons. Fold
  // both legacy values into the canonical "user" role. Ignore databases whose
  // role column is an ENUM that does not allow the new value yet.
  try {
    await sequelize.query(
      "UPDATE users SET role = 'user' WHERE LOWER(role) IN ('member', 'visitors')"
    );
  } catch {
    // A legacy ENUM schema can reject the update; registration still writes the
    // canonical role explicitly, so this is safe to skip.
  }
};
