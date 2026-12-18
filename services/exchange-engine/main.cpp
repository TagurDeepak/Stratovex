#include <algorithm>
#include <chrono>
#include <iostream>
#include <map>
#include <string>
#include <vector>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif
using namespace std;

struct Order { int id, account, side, price, qty; };
struct Plan {
    vector<pair<int,int>> fills;
    int rest = 0, cancel = 0;
};

// Positive side buys. Negate bid prices to sort best first, then sequence.
struct Book {
    using Levels = map<pair<int,int>,Order>;
    Levels bids, asks;
    map<int,Order> lookup;
    void add(Order o) {
        lookup[o.id] = o;
        (o.side == 1 ? bids : asks)[{-o.side * o.price, o.id}] = o;
    }
    Plan match(Order in, int funds) const {
        Plan plan;
        if (!in.side) {
            auto it = lookup.find(in.id);
            if (it != lookup.end() && it->second.account == in.account)
                plan.cancel = in.id;
            return plan;
        }
        const auto& makers = in.side == 1 ? asks : bids;
        for (const auto& level : makers) {
            const Order& o = level.second;
            if (!in.qty || (in.price && in.side * (in.price - o.price) < 0)) break;
            if (o.account == in.account) return plan;
            int amount = min(o.qty, in.qty);
            if (in.side == 1) amount = min(amount, funds / o.price);
            if (!amount) break;
            plan.fills.emplace_back(o.id, amount);
            in.qty -= amount;
            if (in.side == 1) funds -= amount * o.price;
        }
        if (in.price) plan.rest = in.qty;
        return plan;
    }
};

double nowNs() {
#ifdef _WIN32
    static const double scale=[](){
        LARGE_INTEGER frequency;
        QueryPerformanceFrequency(&frequency);
        return 1e9/frequency.QuadPart;
    }();
    LARGE_INTEGER ticks;
    QueryPerformanceCounter(&ticks);
    return ticks.QuadPart*scale;
#else
    return chrono::duration<double,nano>(chrono::steady_clock::now().time_since_epoch()).count();
#endif
}
int benchmark() {
    Book book;
    for (int i=1; i<=32; ++i) book.add({i,0,-1,15000+i/4,2});
    vector<double> samples;
    const int count=200000;
    samples.reserve(count);
    long long checksum=0;
    auto start=nowNs();
    for (int i=0; i<count; ++i) {
        auto before=nowNs();
        auto p=book.match({0,1,1,0,1+i%64},10000000);
        checksum+=p.fills.size();
        samples.push_back(nowNs()-before);
    }
    double seconds=(nowNs()-start)/1e9;
    sort(samples.begin(),samples.end());
    cout<<"plans/s "<<count/seconds<<" p50/p95/p99 ns "<<samples[count/2]<<" "
        <<samples[count*95/100]<<" "<<samples[count*99/100]<<" fills "<<checksum<<"\n";
    return 0;
}

int main(int argc, char** argv) {
    if (argc==2 && string(argv[1])=="bench") return benchmark();
    int n, funds;
    while (cin>>n) {
        if (n<0 || n>200) return 1;
        Book book;
        Order o;
        for (int i=0;i<n;i++) {
            if (!(cin>>o.id>>o.account>>o.side>>o.price>>o.qty) ||
                o.price<1 || o.price>1000000 || o.qty<1 || o.qty>100 ||
                (o.side!=1 && o.side!=-1)) return 1;
            book.add(o);
        }
        if (!(cin>>o.id>>o.account>>o.side>>o.price>>o.qty>>funds) ||
            o.price<0 || o.price>1000000 || o.qty<0 || o.qty>100 ||
            o.side < -1 || o.side>1 || funds<0) return 1;
        auto plan=book.match(o,funds);
        cout<<"{\"fills\":[";
        bool first=true;
        for (auto fill:plan.fills) {
            if (!first) cout<<",";
            cout<<"["<<fill.first<<","<<fill.second<<"]";
            first=false;
        }
        cout<<"],\"rest\":"<<plan.rest<<",\"cancel\":"<<plan.cancel<<"}\n";
    }
}
