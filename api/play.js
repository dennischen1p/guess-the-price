import { vercelHandler } from "../lib/http.js";
import { playRoutes } from "../lib/play.js";
export default vercelHandler(playRoutes);
