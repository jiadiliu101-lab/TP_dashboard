// 刷新心跳：刷新任务写、机器人读（逻辑在 lib/refresh-status.mjs）
import {handle} from '../../lib/refresh-status.mjs';
export const onRequest = (ctx) => handle(ctx);
