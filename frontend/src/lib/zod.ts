import { z } from "zod";

// Without this, zod tries "new Function" to see if it may generate code. Our security policy blocks that,
// and Firefox then shows an error. All forms import zod from here, so it is always set before the first one.
z.config({ jitless: true });

export { z };
