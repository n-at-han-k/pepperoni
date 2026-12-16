cmake_minimum_required(VERSION 3.20)
project(pepperoni_cucumber LANGUAGES CXX)
add_executable(runner main.cpp steps.cpp)
target_include_directories(runner PRIVATE .)
