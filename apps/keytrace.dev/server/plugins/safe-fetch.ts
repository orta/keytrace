import { setFetch } from "@keytrace/runner";
import { safeFetch } from "../utils/safe-fetch";

/** Proof URLs come from strangers, so don't let them reach anything inside our network. */
export default defineNitroPlugin(() => setFetch(safeFetch));
