import { vercelHandler } from "../lib/http.js";
import { ownerRoutes } from "../lib/owner.js";
export default vercelHandler(ownerRoutes);
