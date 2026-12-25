// DeepEval reads these when it is imported, so import this file before it. Nothing is uploaded,
// no .env file is read, and anything it stores stays under evals/results/.
import { join } from "node:path";

const home = join(import.meta.dirname, "results/.deepeval");
process.env.DEEPEVAL_TELEMETRY_OPT_OUT = "1";
process.env.DEEPEVAL_DISABLE_DOTENV = "1";
process.env.DEEPEVAL_CACHE_FOLDER = home;
process.env.DEEPEVAL_HOME = home;
