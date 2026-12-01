import { serveAuthenticated } from "../_glue/serve.ts";
import { WaxError } from "../_domain/errors.ts";

serveAuthenticated(() => {
  throw new WaxError("not_implemented", "send-message is not implemented yet");
});
