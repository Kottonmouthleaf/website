// Sends every 4leafsoftware.com/api/* request to the store server in /worker/src.
import store from '../../worker/src/index.js';

export const onRequest = ctx => store.fetch(ctx.request, ctx.env, ctx);
