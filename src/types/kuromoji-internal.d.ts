declare module 'kuromoji/src/Tokenizer.js' {
  const Tokenizer: new (dic: unknown) => unknown;
  export default Tokenizer;
}
declare module 'kuromoji/src/dict/DynamicDictionaries.js' {
  class DynamicDictionaries {
    token_info_dictionary: { loadTargetMap(b: Uint8Array): unknown; target_map: unknown };
    loadTrie(base: Int32Array, check: Int32Array): void;
    loadTokenInfoDictionaries(tid: Uint8Array, pos: Uint8Array, map: Uint8Array): void;
    loadConnectionCosts(cc: Int16Array): void;
    loadUnknownDictionaries(
      unk: Uint8Array,
      pos: Uint8Array,
      map: Uint8Array,
      cat: Uint8Array,
      compat: Uint32Array,
      invoke: Uint8Array,
    ): void;
  }
  export default DynamicDictionaries;
}
