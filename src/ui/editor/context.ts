import { inject, provide, type InjectionKey } from 'vue';
import type { Editor } from '../../editor/Editor';

const KEY: InjectionKey<Editor> = Symbol('editor');

export function provideEditor(editor: Editor) {
  provide(KEY, editor);
}

/** Access the Editor of the surrounding EditorView. */
export function useEditor(): Editor {
  const e = inject(KEY);
  if (!e) throw new Error('useEditor() called outside of <EditorView>');
  return e;
}

/** MIME type used when dragging an asset from the media panel onto the timeline/viewer. */
/** Drag data of a transition from the panel: its type. */
export const TRANSITION_DRAG_TYPE = 'application/x-videoeditor-transition';
export const ASSET_DRAG_TYPE = 'application/x-video-editor-asset';
