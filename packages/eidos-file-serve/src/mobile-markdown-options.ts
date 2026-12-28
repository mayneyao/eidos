import type { EidosFileUILocale } from "@eidos.space/eidos-file-ui"
import type { MarkdownEditorProps } from "@eidos.space/markdown"

/** Shared touch interactions for standalone files and record content. */
export const mobileMarkdownOptions = {
  toolbarMode: "mobile",
  interactions: {
    toolbar: true,
    blockDrag: false,
    blockSelection: false,
    insertMenu: false,
    collapsibleHeadings: false,
  },
  labels: {
    imageSettings: "图片设置",
    closeImageSettings: "关闭图片设置",
    imageUrl: "图片地址",
    imageAlt: "替代文字",
    imageTitle: "图片标题",
    deleteImage: "删除图片",
    invalidImageUrl: "请输入有效的图片地址",
    saveImage: "保存",
    insertBlock: "插入内容",
    basicBlocks: "基础块",
    textFormat: "文字格式",
    hideKeyboard: "收起键盘",
    closeFind: "关闭面板",
    indent: "增加缩进",
    outdent: "减少缩进",
    paragraph: "正文",
    heading1: "一级标题",
    heading3: "三级标题",
    numberedList: "有序列表",
    codeBlock: "代码块",
    bold: "加粗",
    italic: "斜体",
    strikethrough: "删除线",
    highlight: "高亮",
    inlineCode: "行内代码",
    undo: "撤销",
    redo: "重做",
    heading2: "二级标题",
    quote: "引用",
    bulletList: "无序列表",
    checkList: "待办列表",
    image: "图片",
    attachFile: "文件",
    linkToFile: "链接到文件",
  },
} satisfies Partial<MarkdownEditorProps>

export function getMobileMarkdownOptions(locale: EidosFileUILocale) {
  return {
    ...mobileMarkdownOptions,
    locale,
    labels: locale === "zh" ? mobileMarkdownOptions.labels : undefined,
  }
}
