import { open } from "./cluster.mjs";
import { build } from "./images.mjs";

const c = open();

c.s.candidate = build(c);
c.persist();
console.log(JSON.stringify(c.s.candidate));
