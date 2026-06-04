export function create_id(prefix: string) {
    return `${prefix}-${crypto.randomUUID()}`;
}