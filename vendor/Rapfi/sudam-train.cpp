#include <emscripten.h>
#include <stdint.h>
#include <stdlib.h>
extern "C" uint64_t __llvm_profile_get_size_for_buffer(void);
extern "C" int __llvm_profile_write_buffer(char *);
EM_JS(void, trainingOutput, (char *p, int s), {
    require('node:fs').writeFileSync('training.raw',HEAPU8.slice(p,p+s));
});
extern "C" EMSCRIPTEN_KEEPALIVE void dumpSudamProfile(){
    int n=(int)__llvm_profile_get_size_for_buffer();
    char *p=(char*)malloc(n);
    if(!__llvm_profile_write_buffer(p)) trainingOutput(p,n);
    free(p);
}
