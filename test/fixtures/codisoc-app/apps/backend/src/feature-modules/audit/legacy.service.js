// A legacy violation: the baseline records it, so it never fails a card.
import { findOne } from "../user/user.repo.js";

export const legacy = () => findOne();
