// Resolve declarations, including named subtests, without executing the inspected source.
package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"strconv"
)

func receiver(expr ast.Expr) string {
	switch v := expr.(type) {
	case *ast.Ident:
		return v.Name
	case *ast.StarExpr:
		return receiver(v.X)
	case *ast.IndexExpr:
		return receiver(v.X)
	case *ast.IndexListExpr:
		return receiver(v.X)
	}
	return ""
}

func symbols(path, source string) (map[string]int, error) {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, path, source, parser.SkipObjectResolution)
	if err != nil {
		return nil, err
	}
	result := make(map[string]int)
	var visit func(string, ast.Node, *ast.BlockStmt)
	visit = func(name string, node ast.Node, body *ast.BlockStmt) {
		if line, exists := result[name]; exists {
			err = fmt.Errorf("%s:%d: duplicate symbol: %s", path, line, name)
			return
		}
		result[name] = fset.PositionFor(node.Pos(), false).Line
		ast.Inspect(body, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok || len(call.Args) != 2 {
				return true
			}
			fn, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || fn.Sel.Name != "Run" {
				return true
			}
			key, named := call.Args[0].(*ast.BasicLit)
			child, function := call.Args[1].(*ast.FuncLit)
			if !named || !function || key.Kind != token.STRING {
				return false
			}
			label, e := strconv.Unquote(key.Value)
			if e == nil {
				visit(name+"/"+label, call, child.Body)
			}
			return false
		})
	}
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil || fn.Name.Name == "init" {
			continue
		}
		name := fn.Name.Name
		if fn.Recv != nil {
			name = receiver(fn.Recv.List[0].Type) + "." + name
		}
		visit(name, fn, fn.Body)
	}
	return result, err
}

func main() {
	var sources map[string]string
	if err := json.NewDecoder(os.Stdin).Decode(&sources); err != nil {
		panic(err)
	}
	index := make(map[string]map[string]int)
	for path, source := range sources {
		found, err := symbols(path, source)
		if err != nil {
			panic(err)
		}
		index[path] = found
	}
	if err := json.NewEncoder(os.Stdout).Encode(index); err != nil {
		panic(err)
	}
}
