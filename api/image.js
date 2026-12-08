import { vercelHandler } from "../lib/http.js";
import { imageRoutes } from "../lib/play.js";
export default vercelHandler(imageRoutes);
