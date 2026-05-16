import { ref } from 'vue'
import type { Ref } from 'vue'
const musciUrl = ref('')
export function useMusic(): { musciUrl: Ref<string>; setMusicUrl: (url: string) => void } {
  const setMusicUrl = (url: string): void => {
    musciUrl.value = url
  }
  return {
    musciUrl,
    setMusicUrl
  }
}
