/** Keeps the last result, and gives it again while the function is asked for the same things. */
export function remember<K extends readonly unknown[], T>(make: (...asked: K) => T): (...asked: K) => T {
  let last: { readonly asked: K; readonly result: T } | undefined;
  return (...asked) => {
    if (!last || asked.some((a, i) => a !== last!.asked[i])) last = { asked, result: make(...asked) };
    return last.result;
  };
}
