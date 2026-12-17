#include <cstring>
#include <fstream>
#include <iostream>
#include <string>

#include "steps.hpp"

static const char *skip_ws(const char *s) {
    while (*s == ' ' || *s == '\t') s++;
    return s;
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    std::ifstream in(argv[1]);
    if (!in) return 2;
    int scenarios = 0, steps = 0;
    std::string line;
    while (std::getline(in, line)) {
        const char *s = skip_ws(line.c_str());
        if (std::strncmp(s, "Scenario:", 9) == 0) {
            scenarios++;
        } else if (std::strncmp(s, "When I ...", 10) == 0) {
            step_when_i();
            steps++;
        } else if (std::strncmp(s, "Then ...", 8) == 0) {
            step_then();
            steps++;
        }
    }
    if (scenarios != 5 || steps != 10) {
        std::cerr << "failed: " << scenarios << " scenarios, " << steps << " steps\n";
        return 1;
    }
    std::cout << scenarios << " scenarios, " << steps << " steps passed\n";
    return 0;
}
