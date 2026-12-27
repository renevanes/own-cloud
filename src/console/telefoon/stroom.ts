/** Het kleine deel van node:stream dat de console nodig heeft: iets wat je in een lus uitleest. */
export class Readable { static from<T>(x: AsyncIterable<T>) { return x; } }
export class Transform { constructor() { throw new Error("Een stroom kan niet op de telefoon"); } }
export const pipeline = () => { throw new Error("Een stroom kan niet op de telefoon"); };
export default { Readable, Transform, pipeline };
