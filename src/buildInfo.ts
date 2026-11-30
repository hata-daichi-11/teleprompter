/** 単体 HTML 版としてビルドされたか（vite.single.config.ts で true に置き換える） */
export const SINGLE_FILE: boolean = import.meta.env.VITE_SINGLE_FILE === 'true';
/** file:// で直接開かれているか */
export const IS_FILE_PROTOCOL = typeof location !== 'undefined' && location.protocol === 'file:';
