import { DataTypes, Model } from "sequelize";
import { sequelize } from "../../db.js";

export class ProjectModel extends Model {}

ProjectModel.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    name: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: "projects" },
);
