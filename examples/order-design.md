---
name: 门店订单
description: 店员在柜台核对时间、金额并安排出单。
colors:
  primary: "#205F48"
  on-primary: "#FFFFFF"
  surface: "#FAF9F6"
  on-surface: "#192532"
  urgent: "#AD3629"
typography:
  body:
    fontFamily: "Noto Sans SC"
    fontSize: 16px
    lineHeight: 24px
  amount:
    fontFamily: "Noto Sans SC"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
spacing:
  compact: 8px
  section: 24px
---

# 门店订单

## Overview

店员在收银台用手机快速核对多笔订单。打开列表先看到最接近截止时间的订单，进入详情后能核实金额和取件时间。

## Colors

- 背景用 {colors.surface}，正文用 {colors.on-surface}。
- 每屏只给最重要的操作用 {colors.primary} 实底，文字用 {colors.on-primary}。
- 即将超时的订单用 {colors.urgent} 标注剩余时间，同时保留文字提醒。

## Typography

正文沿用 {typography.body}，中文优先使用思源黑体，缺少字体时使用系统无衬线字体。金额用 {typography.amount}，同列数字右对齐，启用等宽数字。

## Layout

订单内的相关信息间隔 {spacing.compact}，分组间隔 {spacing.section}。窄屏时允许商品名换行，金额和截止时间保持完整。
