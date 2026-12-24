import { z } from "zod";

// Zod tries to generate code for speed. Our content security policy forbids that, and the browser
// would report every attempt. This has to run before any schema is used, so main.tsx imports it first.
z.config({ jitless: true });
