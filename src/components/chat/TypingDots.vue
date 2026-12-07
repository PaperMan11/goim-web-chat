<template>
  <!-- 「正在输入」三点动画：消息列表头部与会话列表预览共用 -->
  <span class="typing-dots" aria-hidden="true"><i /><i /><i /></span>
</template>

<style scoped>
.typing-dots {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}

.typing-dots i {
  width: 3px;
  height: 3px;
  border-radius: 9999px;
  background: currentColor;
  opacity: 0.4;
  animation: typing-bounce 1.2s ease-in-out infinite;
}

.typing-dots i:nth-child(2) {
  animation-delay: 0.15s;
}

.typing-dots i:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes typing-bounce {
  0%,
  60%,
  100% {
    transform: translateY(0);
    opacity: 0.4;
  }

  30% {
    transform: translateY(-3px);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .typing-dots i {
    animation: none;
  }
}
</style>
