import { DataTypes, Model } from "sequelize";
import { sequelize } from "../../db.js";

export class UserModel extends Model {}

UserModel.init(
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    name: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: "users" },
);
