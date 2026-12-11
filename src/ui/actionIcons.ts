import Bookmark from '@lucide/svelte/icons/bookmark'
import BookmarkMinus from '@lucide/svelte/icons/bookmark-minus'
import BringToFront from '@lucide/svelte/icons/bring-to-front'
import ChevronDown from '@lucide/svelte/icons/chevron-down'
import ChevronUp from '@lucide/svelte/icons/chevron-up'
import ClipboardCopy from '@lucide/svelte/icons/clipboard-copy'
import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste'
import Copy from '@lucide/svelte/icons/copy'
import FilePlus from '@lucide/svelte/icons/file-plus'
import Files from '@lucide/svelte/icons/files'
import ImagePlus from '@lucide/svelte/icons/image-plus'
import Layers from '@lucide/svelte/icons/layers'
import MessageSquare from '@lucide/svelte/icons/message-square'
import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus'
import MessageSquareX from '@lucide/svelte/icons/message-square-x'
import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
import RotateCw from '@lucide/svelte/icons/rotate-cw'
import Scissors from '@lucide/svelte/icons/scissors'
import SendToBack from '@lucide/svelte/icons/send-to-back'
import Sparkles from '@lucide/svelte/icons/sparkles'
import Stamp from '@lucide/svelte/icons/stamp'
import Trash2 from '@lucide/svelte/icons/trash-2'

/**
 * One icon per kind of action, wherever it is offered (page menu, selection
 * bar, Document Builder, toolbar menu): the same action always looks the same.
 */
export const actionIcons = {
  duplicate: Copy,
  copy: ClipboardCopy,
  cut: Scissors,
  paste: ClipboardPaste,
  delete: Trash2,
  rotateRight: RotateCw,
  rotateLeft: RotateCcw,
  flatten: Stamp,
  insertImage: ImagePlus,
  insertPage: FilePlus,
  copyPage: Files,
  pastePage: ClipboardPaste,
  bookmark: Bookmark,
  removeBookmark: BookmarkMinus,
  bringToFront: BringToFront,
  bringForward: ChevronUp,
  sendBackward: ChevronDown,
  sendToBack: SendToBack,
  addExplanation: MessageSquarePlus,
  removeExplanation: MessageSquareX,
  generateExplanation: Sparkles,
  // Rows that open a submenu of the actions above (see menuGroup).
  arrange: Layers,
  explanation: MessageSquare,
}
