#include <stdio.h>
#include <string.h>

#include "steps.h"

static const char *skip_ws(const char *s) {
    while (*s == ' ' || *s == '\t') s++;
    return s;
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    FILE *f = fopen(argv[1], "r");
    if (!f) return 2;
    char line[1024];
    int scenarios = 0, steps = 0;
    while (fgets(line, sizeof line, f)) {
        const char *s = skip_ws(line);
        if (strncmp(s, "Scenario:", 9) == 0) {
            scenarios++;
        } else if (strncmp(s, "When I ...", 10) == 0) {
            step_when_i();
            steps++;
        } else if (strncmp(s, "Then ...", 8) == 0) {
            step_then();
            steps++;
        }
    }
    fclose(f);
    if (scenarios != 5 || steps != 10) {
        fprintf(stderr, "failed: %d scenarios, %d steps\n", scenarios, steps);
        return 1;
    }
    printf("%d scenarios, %d steps passed\n", scenarios, steps);
    return 0;
}
