// Owner-only RPC mode switch (paid / free / auto). Logic and auth live in lib/rpcmode-handler.mjs.
import {handle} from '../../lib/rpcmode-handler.mjs';
export const onRequest = (ctx) => handle(ctx);
