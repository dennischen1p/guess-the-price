import { vercelHandler } from "../lib/http.js";
import { hostRoutes } from "../lib/host.js";
export default vercelHandler(hostRoutes);
