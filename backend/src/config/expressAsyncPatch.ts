import express, { type NextFunction, type Request, type Response } from 'express';

// Express 4 does not forward async route rejections to error middleware automatically.
// Obtain Layer via the public Express Router API (avoid internal `express/lib/router/layer`
// requires that serverless bundlers/tracers can drop).
const tempRouter = express.Router() as unknown as {
  get: (path: string, handler: () => void) => void;
  stack?: Array<{ constructor?: { prototype?: Record<string, unknown> } }>;
};
tempRouter.get('/__billx_async_patch__', () => {});
const layerProto = tempRouter.stack?.[0]?.constructor?.prototype;
const origHandleRequest = layerProto?.handle_request as
  | ((this: { handle?: unknown }, req: Request, res: Response, next: NextFunction) => unknown)
  | undefined;

if (layerProto && typeof origHandleRequest === 'function') {
  layerProto.handle_request = function handle_request(
    this: { handle?: unknown },
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    const fn = this.handle;
    if (typeof fn !== 'function' || fn.length > 3) {
      return origHandleRequest.call(this, req, res, next);
    }
    try {
      const result = fn(req, res, next);
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}
