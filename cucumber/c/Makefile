test: runner
	./runner ../features/file-manager.feature

runner: main.c steps.c steps.h
	$(CC) -std=c11 -Wall -Wextra -o runner main.c steps.c

clean:
	rm -f runner
